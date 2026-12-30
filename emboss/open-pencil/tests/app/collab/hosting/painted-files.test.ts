import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, test } from 'bun:test'

import { parseFigFile } from '@open-pencil/core/io/formats/fig'
import { encodePNG, TileGrid } from '@open-pencil/pixels'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { copyFills } from '@open-pencil/scene-graph/copy'
import { isPaintedPicture } from '@open-pencil/scene-graph/images'
import { expectDefined } from '@open-pencil/test-support/assert'

import { createMemoryRecoveryStore } from '@/app/document/recovery/memory'
import { resetRecoveryStoreForTests } from '@/app/document/recovery/store'
import type { RecoveryStore } from '@/app/document/recovery/types'
import type { EditorStore } from '@/app/editor/session'

import {
  createPaintedBoards,
  nextShown,
  shownName,
  shownPixels,
  SIDE
} from '#tests/helpers/collab/painted-board'
import { endWaits, until } from '#tests/helpers/collab/until'

const { paintedBoard, end, close } = createPaintedBoards()

let copies: RecoveryStore
beforeEach(() => {
  copies = createMemoryRecoveryStore()
  resetRecoveryStoreForTests(copies)
})
afterEach(async () => {
  endWaits()
  await close()
  resetRecoveryStoreForTests()
})

/** Each way the app writes a document to a file. */
const WAYS = {
  async save(store: EditorStore) {
    return kept(store, false)
  },
  async autosave(store: EditorStore) {
    return kept(store, true)
  },
  async 'save a copy'(store: EditorStore) {
    let file = new Uint8Array()
    await store.saveFigFileCopy(async (bytes) => {
      file = new Uint8Array(bytes)
    })
    return file
  },
  async 'recovery copy'(store: EditorStore) {
    store.markDocumentChanged()
    await store.persistRecoveryNow()
    return expectDefined(await copies.read(store.getRecoveryId()), 'copy').figBytes
  }
}

async function kept(store: EditorStore, unattended: boolean): Promise<Uint8Array> {
  const files: File[] = []
  store.setDocumentSource('design.fig', 'fig')
  store.setKeptDocumentSource({ keep: async (file) => void files.push(file) })
  store.markDocumentChanged()
  expect(await store.saveFigFile({ unattended })).toBe(true)
  return new Uint8Array(await expectDefined(files.at(0), 'file').arrayBuffer())
}

const written = async (store: EditorStore, way: keyof typeof WAYS) =>
  parseFigFile((await WAYS[way](store)).slice().buffer)

/** The pictures of a file, by name. */
const picturesIn = (file: SceneGraph) => [...file.images.keys()].toSorted()

const photoIn = (file: SceneGraph) =>
  expectDefined(
    [...file.getAllNodes()].find(({ name }) => name === 'Photo'),
    'saved layer'
  ).id

test.each(Object.keys(WAYS) as (keyof typeof WAYS)[])(
  'strokes the host took back on a board are in no file: %s',
  async (way) => {
    const { store, visitor, id, imageHash } = await paintedBoard()
    const both = await nextShown(visitor.graph, id, '')
    store.undoAction()
    const one = await nextShown(visitor.graph, id, both)
    for (const { graph, file } of [
      { graph: store.graph, file: await written(store, way) },
      { graph: visitor.graph, file: await written(visitor, way) }
    ]) {
      expect(file.images.has(both)).toBe(false)
      expect(await shownPixels(file, photoIn(file))).toEqual(await shownPixels(graph, id))
    }

    // Two undone now, and the picture as it was before any painting is an ordinary one.
    store.undoAction()
    await nextShown(visitor.graph, id, one)
    expect(picturesIn(await written(store, way))).toEqual([imageHash])
    expect(picturesIn(await written(visitor, way))).toEqual([imageHash])
  }
)

test('a stroke is back after a save without it and a redo, for both', async () => {
  const { store, visitor, id } = await paintedBoard()
  const both = await nextShown(visitor.graph, id, '')
  const pixels = await shownPixels(store.graph, id)
  store.undoAction()
  await nextShown(visitor.graph, id, both)
  await written(store, 'save')
  await written(visitor, 'save')
  store.redoAction()
  await until(() => shownName(visitor.graph, id) === both)
  for (const side of [store, visitor]) {
    const file = await written(side, 'save')
    expect(file.images.has(both)).toBe(true)
    expect(await shownPixels(file, photoIn(file))).toEqual(pixels)
  }
})

test('a picture another layer still shows stays in the files', async () => {
  const { store, visitor, id } = await paintedBoard()
  const both = await nextShown(visitor.graph, id, '')
  const pixels = await shownPixels(store.graph, id)
  const copy = store.graph.createNode('RECTANGLE', store.state.currentPageId, {
    name: 'Copy',
    width: SIDE,
    height: SIDE,
    fills: copyFills(expectDefined(store.graph.getNode(id), 'layer').fills)
  })
  await until(() => visitor.graph.getNode(copy.id) !== undefined)
  store.undoAction()
  await nextShown(visitor.graph, id, both)
  for (const side of [store, visitor]) {
    const file = await written(side, 'save')
    const saved = [...file.getAllNodes()].find(({ name }) => name === 'Copy')
    expect(await shownPixels(file, expectDefined(saved, 'saved copy').id)).toEqual(pixels)
    expect(await shownPixels(file, photoIn(file))).toEqual(await shownPixels(side.graph, id))
  }
})

test('files saved after the board has ended lack strokes undone on it', async () => {
  const { store, visitor, id } = await paintedBoard()
  const both = await nextShown(visitor.graph, id, '')
  store.undoAction()
  const one = await nextShown(visitor.graph, id, both)
  await end(store)
  for (const side of [store, visitor]) {
    const file = await written(side, 'save')
    expect(file.images.has(both)).toBe(false)
    expect(file.images.has(one)).toBe(true)
  }
  // Undo goes on as before, and so do the files.
  const undone = await shownPixels(store.graph, id)
  store.redoAction()
  expect(await shownPixels(store.graph, id)).not.toEqual(undone)
  const file = await written(store, 'save')
  expect(file.images.has(both)).toBe(true)
  expect(file.images.has(one)).toBe(false)
})

test('an ordinary picture that nothing shows any more stays in the files', async () => {
  const { store, visitor, id } = await paintedBoard()
  await nextShown(visitor.graph, id, '')
  const blue = new Uint8ClampedArray(SIDE * SIDE * 4).map((_, i) => (i % 4 < 2 ? 0 : 255))
  const bytes = encodePNG(TileGrid.fromRgba(blue, SIDE, SIDE))
  const ordinary = store.storeImage(new Uint8Array(bytes))
  const layer = store.graph.createNode('RECTANGLE', store.state.currentPageId, {
    name: 'Ordinary',
    fills: [
      {
        type: 'IMAGE',
        imageHash: ordinary,
        imageScaleMode: 'FILL',
        opacity: 1,
        visible: true,
        color: { r: 0, g: 0, b: 0, a: 1 }
      }
    ]
  })
  await until(() => visitor.graph.images.has(ordinary))
  store.graph.updateNode(layer.id, { fills: [] })
  await until(() => visitor.graph.getNode(layer.id)?.fills.length === 0)
  for (const side of [store, visitor]) {
    const file = await written(side, 'save')
    expect(file.images.has(ordinary)).toBe(true)
  }
})

test('a guest still holds undone strokes while the board is open, told apart as painted', async () => {
  const { store, visitor, id, imageHash } = await paintedBoard()
  const both = await nextShown(visitor.graph, id, '')
  store.undoAction()
  await nextShown(visitor.graph, id, both)
  // Kept for a redo, so whoever is on the board can still read them until it ends.
  expect(isPaintedPicture(expectDefined(visitor.graph.images.get(both), 'undone'))).toBe(true)
  store.undoAction()
  await until(() => shownName(visitor.graph, id) === imageHash)
  expect(isPaintedPicture(expectDefined(visitor.graph.images.get(imageHash), 'first'))).toBe(false)
})
