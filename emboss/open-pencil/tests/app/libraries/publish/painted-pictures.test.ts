import { afterEach, describe, expect, test } from 'bun:test'

import {
  MemoryLibraryCatalog,
  readPublishedLibraryRevision,
  serializeLibraryRevision,
  type LibraryCatalog
} from '@open-pencil/core/library'
import { encodePNG, TileGrid } from '@open-pencil/pixels'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'
import { asDouble } from '@open-pencil/test-support/doubles'

import { createMemoryRecoveryStore } from '@/app/document/recovery/memory'
import { resetRecoveryStoreForTests } from '@/app/document/recovery/store'
import { createEditorStore, type EditorStore } from '@/app/editor/session'
import {
  discoverPublicationChanges,
  publishDocumentLibrary
} from '@/app/libraries/publish/document'

import { settle } from '#tests/helpers/async'

/** What a document's painted pictures keep in memory. */
interface PaintedStates {
  states: Map<string, { grid: unknown; png: unknown }>
}

const PHOTO = { libraryId: 'kit', name: 'Kit', selectedAssetKeys: new Set(['photo']) }
const SAYS =
  'The picture on “Beach” could not be read, so nothing was published. Wait a moment and publish again. If that doesn’t help, undo or redo to another step, or delete the layer.'

let store: EditorStore
afterEach(() => {
  store.dispose()
  resetRecoveryStoreForTests()
})

/** A document with a file, and a component that holds a picture. */
async function libraryFile() {
  resetRecoveryStoreForTests(createMemoryRecoveryStore())
  store = createEditorStore(new SceneGraph())
  const component = store.graph.createNode('COMPONENT', store.state.currentPageId, {
    name: 'Card',
    componentKey: 'photo'
  })
  const imageHash = store.storeImage(new Uint8Array(encodePNG(new TileGrid(64, 64))))
  const { id } = store.graph.createNode('RECTANGLE', component.id, {
    name: 'Beach',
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
  const writes = { count: 0 }
  const file = asDouble<FileSystemFileHandle>({
    kind: 'file',
    name: 'Kit.fig',
    getFile: async () => new File([new Uint8Array()], 'Kit.fig', { lastModified: 1 }),
    createWritable: async () => {
      writes.count++
      return new WritableStream<Uint8Array>()
    }
  })
  store.setDocumentSource('Kit.fig', 'fig', file)
  await settle()
  return { id, writes }
}

async function paint(id: string, y: number): Promise<void> {
  const session = await store.pictures.open(id)
  const stroke = session.beginStroke({
    size: 10,
    hardness: 1,
    flow: 1,
    spacing: 0.1,
    opacity: 1,
    color: [255, 0, 0]
  })
  stroke.add([{ x: 20, y, pressure: 1 }])
  stroke.end()
  await session.close()
}

/** Takes the pixels of the picture `id` shows out of memory, as a full memory does; gives them back. */
function takePixels(id: string): () => void {
  const [fill] = expectDefined(store.graph.getNode(id), 'layer').fills
  const { states } = asDouble<{ store: PaintedStates }>(store.graph.images).store
  const state = expectDefined(states.get(expectDefined(fill.imageHash, 'picture')), 'state')
  const { grid, png } = state
  Object.assign(state, { grid: null, png: null })
  return () => void Object.assign(state, { grid, png })
}

const kept = async () =>
  serializeLibraryRevision(expectDefined(await readPublishedLibraryRevision(store.graph), 'kept'))

/** Publishes a painted picture, paints on, and publishes again while its pixels are away. */
async function publishWithoutPixels(target: LibraryCatalog | null): Promise<void> {
  const { id, writes } = await libraryFile()
  await paint(id, 20)
  const first = await publishDocumentLibrary(store, target, PHOTO)
  const before = await kept()
  const written = writes.count
  expect(written).toBeGreaterThan(0)

  await paint(id, 45)
  const giveBack = takePixels(id)
  // As the dialog opens, and as its button is pressed.
  await expect(discoverPublicationChanges(store, target)).rejects.toThrow(SAYS)
  await expect(publishDocumentLibrary(store, target, PHOTO)).rejects.toThrow(SAYS)
  expect(await kept()).toEqual(before)
  expect(writes.count).toBe(written)
  if (target) {
    const [listed] = await target.listLibraries()
    expect(listed.latestRevisionId).toBe(first.manifest.revisionId)
    const { images } = (await target.getRevision('kit', first.manifest.revisionId)).graph
    expect([...images]).toEqual([...first.graph.images])
  }

  giveBack()
  const { changes } = await discoverPublicationChanges(store, target)
  expect(changes.map(({ kind, asset }) => [kind, asset.key])).toEqual([['modified', 'photo']])
  const second = await publishDocumentLibrary(store, target, PHOTO)
  expect(second.manifest.previousRevisionId).toBe(first.manifest.revisionId)
  expect(await kept()).not.toEqual(before)
}

describe('publishing a library whose picture’s pixels are away', () => {
  test('says which one, and leaves the version a library file published', () =>
    publishWithoutPixels(null))

  test('says which one, and leaves the version a workspace holds', () =>
    publishWithoutPixels(new MemoryLibraryCatalog()))
})
