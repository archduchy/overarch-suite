import { afterEach, beforeEach, expect, test } from 'bun:test'

import type { PictureSession } from '@open-pencil/core/pixels'
import { emptyEdit, encodePNG, TileGrid, type TileEdit } from '@open-pencil/pixels'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'
import { asDouble } from '@open-pencil/test-support/doubles'

import { pageAsksBeforeLeaving, releaseSavedPictures } from '@/app/document/close/exit'
import { createMemoryRecoveryStore } from '@/app/document/recovery/memory'
import { resetRecoveryStoreForTests } from '@/app/document/recovery/store'
import type { RecoveryStore } from '@/app/document/recovery/types'
import { createEditorStore, type EditorStore } from '@/app/editor/session'
import { createTab, getTabsSnapshot, removeTab } from '@/app/tabs/state'

import { later, settle } from '#tests/helpers/async'

const closeDocuments = () => {
  for (const tab of getTabsSnapshot()) if (tab.kind === 'document') removeTab(tab)
}

let copies: RecoveryStore
let store: EditorStore
let session: PictureSession

/** A saved document with its picture open, in a tab whose dot was drawn already. */
beforeEach(async () => {
  closeDocuments()
  copies = createMemoryRecoveryStore()
  resetRecoveryStoreForTests(copies)
  store = createEditorStore(new SceneGraph())
  const imageHash = store.storeImage(new Uint8Array(encodePNG(new TileGrid(64, 64))))
  const color = { r: 0, g: 0, b: 0, a: 1 }
  const { id } = store.graph.createNode('RECTANGLE', store.state.currentPageId, {
    width: 64,
    height: 64,
    fills: [{ type: 'IMAGE', imageHash, imageScaleMode: 'FILL', opacity: 1, visible: true, color }]
  })
  createTab(store)
  await settle()
  const file = { kind: 'file', name: 'Beach.fig', getFile: async () => new File([], 'Beach.fig') }
  store.setDocumentSource('Beach.fig', 'fig', asDouble<FileSystemFileHandle>(file))
  store.state.autosaveEnabled = false
  await settle()
  store.markDocumentSaved()
  await store.pictures.open(id)
  session = expectDefined(store.pictures.session, 'open picture')
  expect(pageAsksBeforeLeaving()).toBe(false)
})

afterEach(() => {
  closeDocuments()
  resetRecoveryStoreForTests()
})

function beginStroke() {
  const stroke = session.beginStroke({
    size: 10,
    hardness: 1,
    flow: 1,
    spacing: 0.1,
    opacity: 1,
    color: [255, 0, 0]
  })
  stroke.add([{ x: 20, y: 20, pressure: 1 }])
  return stroke
}

test('closing the window asks while a stroke is drawn, and once it is done', () => {
  const stroke = beginStroke()
  expect(pageAsksBeforeLeaving()).toBe(true)
  stroke.end()
  expect(pageAsksBeforeLeaving()).toBe(true)
})

test('closing the window asks no more once the stroke was taken back', () => {
  beginStroke().cancel()
  expect(pageAsksBeforeLeaving()).toBe(false)
})

test('closing the window asks while an edit is worked out and a finished stroke waits for it', async () => {
  const worked = Promise.withResolvers<TileEdit>()
  const applied = session.apply('Fill', () => worked.promise)
  await settle()
  beginStroke().end()
  expect(session.drawing).toBe(false)
  expect(pageAsksBeforeLeaving()).toBe(true)
  worked.resolve(emptyEdit())
  await applied
  expect(pageAsksBeforeLeaving()).toBe(true)
  store.markDocumentSaved()
  expect(pageAsksBeforeLeaving()).toBe(false)
})

async function copied(): Promise<string> {
  for (let i = 0; i < 200 && (await copies.list()).length === 0; i++) await later(10)
  return expectDefined((await copies.list()).at(0), 'copy').id
}

test('a saved document in a tab leaves no copy behind when the window closes', async () => {
  await copied()
  await releaseSavedPictures()
  expect(await copies.list()).toEqual([])
  expect(pageAsksBeforeLeaving()).toBe(false)
})

test('a copy opened after a crash is unsaved work, and stays though nothing more was painted', async () => {
  await store.pictures.session?.close()
  await store.persistRecoveryNow()
  const photo = [...store.graph.getAllNodes()].find(({ type }) => type === 'RECTANGLE')
  const { id } = await copies.write({
    id: 'crashed-copy',
    sessionId: 'crashed',
    documentName: 'Beach',
    source: null,
    versionsId: null,
    hosted: false,
    figBytes: new Uint8Array([1]),
    cover: null
  })
  await store.adoptRecoverySnapshot(id)
  await store.pictures.open(expectDefined(photo, 'picture').id)
  await settle()
  expect(pageAsksBeforeLeaving()).toBe(true)
  await releaseSavedPictures()
  expect((await copies.list()).map((copy) => copy.id)).toEqual([id])
})
