/** The untouched picture goes wherever the layer goes: files, copies, instances, shared boards. */
import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'

import { exportFigFile, parseFigFile, populateAllFigPages } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { pictureOriginalOf } from '@open-pencil/scene-graph/pictures'
import { expectDefined } from '@open-pencil/test-support/assert'

import { setInMemoryClipboardPayload } from '@/app/editor/clipboard/memory'
import { pasteClipboardHTML } from '@/app/editor/clipboard/paste/content'
import { removeBackgrounds } from '@/app/editor/picture/background/remove'
import { applyCrop } from '@/app/editor/picture/crop/open'
import { bringBackOriginals, replacePicture } from '@/app/editor/picture/edits'
import { pictureOf } from '@/app/editor/picture/shown'

import { endBoards, shared } from '#tests/helpers/collab/honest/board'
import {
  addPicture,
  createEditorStore,
  look,
  pictureAt,
  png,
  removed,
  type EditorStore
} from '#tests/helpers/picture/document'
import { useWorkerDouble, type WorkerDouble } from '#tests/helpers/picture/worker'
import { clearToasts } from '#tests/helpers/toasts'

let worker: WorkerDouble
beforeAll(initCodec)
beforeEach(() => {
  worker = useWorkerDouble()
})
afterEach(async () => {
  worker.restore()
  await endBoards()
  clearToasts()
})

async function cut(store: EditorStore, id: string) {
  worker.outcomes = [removed(png(2))]
  await removeBackgrounds(store, [pictureAt(store, id)])
}

/** The bytes the only picture layer of `graph` shows, and those it came from. */
function shown(graph: SceneGraph) {
  const [picture] = [...graph.nodes.values()].flatMap((node) => pictureOf(node) ?? [])
  return {
    now: graph.images.get(picture.hash),
    before: picture.original === null ? null : graph.images.get(picture.original)
  }
}

const both = { now: png(2), before: png(1) }

test('a saved and opened .fig has both pictures, and neither once it is replaced', async () => {
  const store = createEditorStore()
  const id = addPicture(store)
  await cut(store, id)
  const reopened = async () => {
    const bytes = await exportFigFile(store.graph)
    const graph = await parseFigFile(bytes.slice().buffer)
    populateAllFigPages(graph)
    return graph
  }
  expect(shown(await reopened())).toEqual(both)

  replacePicture(store, pictureAt(store, id), png(7))
  const graph = await reopened()
  expect(shown(graph)).toEqual({ now: png(7), before: null })
})

test('a copy in another document, a duplicate and an instance bring the original back', async () => {
  const from = createEditorStore()
  const id = addPicture(from)
  await cut(from, id)
  from.select([id])
  const payload = expectDefined(await from.prepareCopy(), 'copy')
  const to = createEditorStore()
  setInMemoryClipboardPayload(payload)
  await pasteClipboardHTML(to, payload.html)
  expect(shown(to.graph)).toEqual(both)

  from.duplicateSelected()
  const [copy] = from.state.selectedIds
  expect(copy).not.toBe(id)
  bringBackOriginals(from, [pictureAt(from, copy)])
  expect(from.graph.images.get(pictureAt(from, copy).hash)).toEqual(png(1))
  expect(from.graph.images.get(pictureAt(from, id).hash)).toEqual(png(2))

  from.select([id])
  from.createComponentFromSelection()
  const [component] = from.state.selectedIds
  const instance = expectDefined(from.createInstanceFromComponent(component), 'instance')
  const inside = [instance, ...from.graph.getChildren(instance).map((child) => child.id)].find(
    (each) => pictureOf(expectDefined(from.graph.getNode(each), 'layer'))
  )
  const picture = pictureAt(from, expectDefined(inside, 'picture in the instance'))
  expect(picture.original).not.toBeNull()
  bringBackOriginals(from, [picture])
  expect(from.graph.images.get(pictureAt(from, picture.node.id).hash)).toEqual(png(1))
  expect(from.graph.images.get(pictureAt(from, id).hash)).toEqual(png(2))
})

describe('on a shared board', () => {
  test('a guest removes, crops, adjusts, replaces and brings back; the host lets them', async () => {
    const board = await shared((store) => [
      addPicture(store),
      addPicture(store, png(3), { x: 300, rotation: 30, flipX: true })
    ])
    const { guest, host, made } = board
    const [id, other] = made
    await cut(guest, id)
    await board.sound()
    expect(pictureAt(host, id).original).toBe(pictureAt(guest, id).original)
    for (const store of [host, guest]) {
      const { hash, original } = pictureAt(store, id)
      expect(store.graph.images.get(hash)).toEqual(png(2))
      expect(store.graph.images.get(original ?? '')).toEqual(png(1))
    }

    applyCrop(guest, pictureAt(guest, id), { x: 50, y: 10, width: 100, height: 90 })
    applyCrop(guest, pictureAt(guest, other), { x: 20, y: 0, width: 100, height: 150 })
    const { fill, index, node } = pictureAt(guest, id)
    guest.updateNodeWithUndo(
      node.id,
      { fills: node.fills.with(index, { ...fill, filters: { exposure: 0.4 } }) },
      'Adjust picture'
    )
    await board.sound()
    expect(look(host, other).width).toBe(100)

    // The host brings back what the guest took away, from the picture the guest's edit kept.
    bringBackOriginals(host, [pictureAt(host, id)])
    await board.sound()
    expect(guest.graph.images.get(pictureAt(guest, id).hash)).toEqual(png(1))
    expect(pictureAt(guest, id).original).toBeNull()

    replacePicture(guest, pictureAt(guest, other), png(9))
    await board.sound()
    expect(host.graph.images.get(pictureAt(host, other).hash)).toEqual(png(9))
    guest.undoAction()
    await board.sound()
    expect(host.graph.images.get(pictureAt(host, other).hash)).toEqual(png(3))
  })
})

test('a file without the original says there is none to bring back', () => {
  const store = createEditorStore()
  const picture = pictureAt(store, addPicture(store))
  expect(pictureOriginalOf(picture.node, picture.fill)).toBeNull()
})
