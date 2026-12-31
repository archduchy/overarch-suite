/** "Save a clean copy" with real pictures and files; only the file picker is a stand-in. */
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'bun:test'

import { pick } from 'es-toolkit'

import { parseFigFile, populateAllFigPages } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { decodePNG, encodePNG, TileGrid } from '@open-pencil/pixels'
import { earlierPictures, recipeOf, withClipToBelow } from '@open-pencil/scene-graph/pictures'
import { expectDefined } from '@open-pencil/test-support/assert'
import { asDouble } from '@open-pencil/test-support/doubles'
import { messageStores } from '@open-pencil/vue/i18n'

import { askCleanCopy, cleanCopyQuestion, saveCleanCopy } from '@/app/document/clean-copy'
import { cleanCopyParts } from '@/app/document/clean-copy/parts'
import { wholePicturesMessage } from '@/app/document/clean-copy/whole'
import { writeCleanCopy } from '@/app/document/clean-copy/write'
import * as capability from '@/app/document/io/capability'
import { removeBackgrounds } from '@/app/editor/picture/background/remove'
import { toast } from '@/app/shell/ui'
import { closeTab, createTab } from '@/app/tabs'

import {
  addPicture,
  createEditorStore,
  pictureAt,
  type EditorStore
} from '#tests/helpers/picture/document'
import { useWorkerDouble, type WorkerDouble } from '#tests/helpers/picture/worker'

const SIZE = 48
const SECRET = [12, 200, 34, 255]

/** A red square on green, which cutting out hides. */
function redOnGreen(): Uint8Array<ArrayBuffer> {
  const rgba = new Uint8ClampedArray(SIZE * SIZE * 4)
  for (let at = 0; at < rgba.length; at += 4) rgba.set(SECRET, at)
  for (let y = 16; y < 32; y++) {
    for (let x = 16; x < 32; x++) rgba.set([255, 0, 0, 255], (y * SIZE + x) * 4)
  }
  return new Uint8Array(encodePNG(TileGrid.fromRgba(rgba, SIZE, SIZE)))
}

/** A file the browser gives out, with what is written to it. */
function pickedFile(name: string) {
  const parts: Uint8Array[] = []
  const handle: FileSystemFileHandle = asDouble<FileSystemFileHandle>({
    name,
    isSameEntry: async (other: FileSystemHandle) => other === handle,
    getFile: async () => asDouble<File>({ lastModified: 1, size: 1 }),
    createWritable: async () =>
      asDouble<FileSystemWritableFileStream>({
        write: async (data: unknown) => {
          if (data instanceof Uint8Array) parts.push(data)
        },
        close: async () => undefined
      })
  })
  return { handle, parts }
}

let worker: WorkerDouble
let store: EditorStore
let id: string
beforeAll(initCodec)
beforeEach(async () => {
  worker = useWorkerDouble()
  worker.real = true
  store = createEditorStore()
  id = addPicture(store, redOnGreen(), { width: SIZE, height: SIZE })
  await removeBackgrounds(store, [pictureAt(store, id)])
  toast.toasts.value = []
})
afterEach(() => {
  worker.restore()
  vi.restoreAllMocks()
  cleanCopyQuestion.value = null
  store.dispose()
})

test('the question names the mask and the pictures that go', () => {
  askCleanCopy(store)
  const { goes } = expectDefined(cleanCopyQuestion.value, 'question')
  expect(goes).toMatchObject({ masks: 1, hidden: 0, library: false })
  expect(goes.earlier).toBeGreaterThan(0)
})

test('the copy shows the same and holds nothing the mask hides, and the document stays', async () => {
  const { handle, parts } = pickedFile('For others.fig')
  const pick = vi.spyOn(capability, 'pickBrowserSaveFile').mockResolvedValue(handle)
  const before = {
    name: store.state.documentName,
    unsaved: store.hasUnsavedChanges(),
    recipe: recipeOf(expectDefined(store.graph.getNode(id), 'layer')),
    images: [...store.graph.images.keys()]
  }

  expect(await saveCleanCopy(store)).toBe(true)

  expect(pick.mock.calls[0]?.[0].suggestedName).toBe(`${before.name} (clean copy).fig`)
  const copy = await parseFigFile(expectDefined(parts[0], 'file').slice().buffer)
  await populateAllFigPages(copy)
  const layers = [...copy.nodes.values()].filter((node) => node.fills.some((f) => f.imageHash))
  expect(layers).toHaveLength(1)
  expect(recipeOf(layers[0])).toBeNull()
  expect(earlierPictures(layers[0])).toEqual([])
  expect(copy.images.size).toBe(1)
  const shown = await decodePNG(expectDefined([...copy.images.values()][0], 'picture'))
  expect(shown.colorAt(20, 20)).toEqual([255, 0, 0, 255])
  expect(shown.colorAt(4, 4)).toEqual([0, 0, 0, 0])

  expect(store.state.documentName).toBe(before.name)
  expect(store.hasUnsavedChanges()).toBe(before.unsaved)
  expect(store.getDocumentFileHandle()).toBeNull()
  expect(recipeOf(expectDefined(store.graph.getNode(id), 'layer'))).toEqual(before.recipe)
  expect([...store.graph.images.keys()]).toEqual(before.images)
  expect(toast.toasts.value.map(({ message }) => message)).toEqual(['Saved “For others.fig”.'])
})

test('says when an edited picture could not be checked', async () => {
  const { handle } = pickedFile('Copy.fig')
  vi.spyOn(capability, 'pickBrowserSaveFile').mockResolvedValue(handle)
  const node = expectDefined(store.graph.getNode(id), 'layer')
  const shown = expectDefined(node.fills[0]?.imageHash, 'picture')
  const cleaned = await writeCleanCopy(store)
  expect(cleaned?.left.unchecked).toBe(0)

  // A picture only the canvas reads, with a mask of its own over it.
  store.graph.images.set(shown, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))
  await saveCleanCopy(store)
  const said = toast.toasts.value.map(({ message, sticky }) => ({ message, sticky }))
  expect(said).toContainEqual({
    message:
      '1 edited picture couldn’t be checked. It may still have colors where it is see-through.',
    sticky: true
  })
})

test('the question and the end name the layers whose hidden parts stay', async () => {
  const { handle } = pickedFile('Copy.fig')
  vi.spyOn(capability, 'pickBrowserSaveFile').mockResolvedValue(handle)
  const clip = (layer: string) => {
    const node = expectDefined(store.graph.getNode(layer), 'layer')
    store.graph.updateNode(layer, { pluginData: withClipToBelow(node, true) })
  }
  const small = { width: 10, height: 10 }
  store.graph.createNode('RECTANGLE', store.state.currentPageId, { name: 'Below', ...small })
  for (const name of ['Lake', 'Hill'])
    clip(
      addPicture(store, redOnGreen(), {
        name,
        width: SIZE,
        height: SIZE,
        motionPresets: [{ kind: 'rotation', settings: {}, offset: 0 }]
      })
    )

  askCleanCopy(store)
  const { goes } = expectDefined(cleanCopyQuestion.value, 'question')
  const message =
    '2 layers still have their whole pictures, with the parts that a mask or another layer hides. In: Hill, Lake.'
  const stays = cleanCopyParts(goes, messageStores.files.get()).find((part) => part.id === 'stays')
  expect(stays?.lines).toContain(message)

  expect(await saveCleanCopy(store)).toBe(true)
  const said = toast.toasts.value.map((shown) => pick(shown, ['message', 'variant', 'sticky']))
  expect(said).toContainEqual({ message, variant: 'warning', sticky: true })
})

test('the question names the parts that a layer hides, and says nothing goes only without any', () => {
  const plain = createEditorStore()
  const said = () => {
    askCleanCopy(plain)
    const { goes } = expectDefined(cleanCopyQuestion.value, 'question')
    return cleanCopyParts(goes, messageStores.files.get()).find((part) => part.id === 'goes')?.lines
  }
  const small = { width: 10, height: 10 }
  plain.graph.createNode('RECTANGLE', plain.state.currentPageId, { name: 'Below', ...small })
  const layer = addPicture(plain, redOnGreen(), { width: SIZE, height: SIZE })
  expect(said()).toEqual(['Nothing: no hidden pictures were found.'])
  const node = expectDefined(plain.graph.getNode(layer), 'layer')
  plain.graph.updateNode(layer, { pluginData: withClipToBelow(node, true) })
  expect(said()).toEqual(['Any part of 1 picture that a mask or another layer hides'])
  plain.dispose()
})

test('names only some of many layers, and cuts long names', () => {
  const names = ['A'.repeat(40), 'B', 'B', '  ', 'C', 'D', 'E', 'F', 'G']
  expect(wholePicturesMessage(names)).toEndWith(` In: ${'A'.repeat(31)}…, B, C, D, E and 2 more.`)
  expect(wholePicturesMessage([''])).toStartWith('1 layer still has its whole picture')
})

test('never writes over the file of an open document, also not over its own', async () => {
  const { handle, parts } = pickedFile('Mine.fig')
  vi.spyOn(capability, 'pickBrowserSaveFile').mockResolvedValue(handle)
  const tab = createTab()
  try {
    tab.store.setDocumentSource('Mine.fig', 'fig', handle)
    for (const document of [store, tab.store]) {
      toast.toasts.value = []
      expect(await saveCleanCopy(document)).toBe(false)
      expect(parts).toHaveLength(0)
      expect(toast.toasts.value.map(({ variant, message }) => [variant, message])).toEqual([
        ['error', expect.stringContaining('"Mine.fig" is open as')]
      ])
    }
  } finally {
    await closeTab(tab.id, 'discard')
  }
})

test('choosing no file makes no copy and says nothing', async () => {
  vi.spyOn(capability, 'pickBrowserSaveFile').mockRejectedValue(new DOMException('', 'AbortError'))
  expect(await saveCleanCopy(store)).toBe(false)
  expect(toast.toasts.value).toEqual([])
})
