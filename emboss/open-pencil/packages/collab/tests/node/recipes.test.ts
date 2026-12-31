import { expect, test } from 'bun:test'

import { openCollabRoom, type RoomEditor } from '#collab/room/session'

import { SceneGraph, type Fill, type SceneNode } from '@open-pencil/scene-graph'
import { computeImageHash } from '@open-pencil/scene-graph/images'
import {
  earlierPictures,
  layersWithEarlierPictures,
  listedImages,
  recipeChanges,
  recipeOf,
  recipeState,
  withoutOriginal
} from '@open-pencil/scene-graph/pictures'
import { expectDefined } from '@open-pencil/test-support/assert'
import { createMemoryRooms } from '@open-pencil/test-support/collab/memory-transport'

import { createRoomViewer } from '../helpers/viewer'

/** Bytes a search finds only where this picture is. */
const bytesOf = (seed: number) => Uint8Array.from({ length: 48 }, (_, at) => (at * seed + 7) % 251)
const ORIGINAL = bytesOf(3)
const PAINTED = bytesOf(5)
const MASK = bytesOf(11)
const RESULT = bytesOf(13)

const fillOf = (imageHash: string): Fill => ({
  type: 'IMAGE',
  imageHash,
  imageScaleMode: 'FILL',
  opacity: 1,
  visible: true,
  color: { r: 0, g: 0, b: 0, a: 1 }
})

/** A document with a masked layer over a painted photo, before it is shared. */
function maskedDocument() {
  const graph = new SceneGraph()
  const store = (bytes: Uint8Array) => {
    const name = computeImageHash(bytes)
    graph.images.set(name, bytes)
    return name
  }
  const node = graph.createNode('RECTANGLE', graph.getPages()[0].id, {
    name: 'Photo',
    fills: [fillOf(store(ORIGINAL))]
  })
  const paint = (mask: Uint8Array, shown: Uint8Array) => {
    const parts = {
      shown: store(shown),
      source: store(PAINTED),
      original: store(ORIGINAL),
      mask: { image: store(mask), on: true, density: 1, feather: 0, linked: true }
    }
    const recipe = { version: 1 as const, ...parts, images: listedImages(parts) }
    const layer = expectDefined(graph.getNode(node.id), 'layer')
    graph.updateNode(node.id, recipeChanges(layer, 0, fillOf(recipe.shown), recipe))
  }
  paint(MASK, RESULT)
  const layer = () => expectDefined(graph.getNode(node.id), 'layer')
  return { graph, layer, paint }
}

async function share(graph: SceneGraph) {
  const rooms = createMemoryRooms()
  const editor: RoomEditor = {
    ...createRoomViewer(graph),
    isReadOnly: () => false,
    onEditorEvent: graph.emitter.on.bind(graph.emitter) as RoomEditor['onEditorEvent']
  }
  const host = openCollabRoom({ roomId: 'room', editor, joinRoom: rooms.join })
  host.shareDocument()
  const guest = createRoomViewer()
  const visit = openCollabRoom({ roomId: 'room', editor: guest, joinRoom: rooms.join })
  const settle = async () => {
    host.sendUnsent()
    for (let turn = 0; turn < 5; turn++) {
      await Bun.sleep(2)
      await rooms.settle()
    }
  }
  await settle()
  return {
    guest: guest.graph,
    settle,
    /** The bytes of all pictures on the board. */
    pictures: () => [...host.ydoc.getMap<Uint8Array>('images').values()],
    records: () => JSON.stringify(host.ydoc.getMap('nodes').toJSON()),
    close: () => {
      visit.dispose()
      host.dispose()
    }
  }
}

const bytesIn = (graph: SceneGraph, node: SceneNode) =>
  expectDefined(recipeOf(node), 'recipe').images.map((name) => graph.images.get(name))

test('a masked layer comes to others with every picture, and so does a new mask', async () => {
  const { graph, layer, paint } = maskedDocument()
  const room = await share(graph)
  const there = () => expectDefined(room.guest.getNode(layer().id), 'layer')
  expect(recipeOf(there())).toEqual(recipeOf(layer()))
  expect(recipeState(there(), room.guest.images)).toBe('fits')
  expect(new Set(bytesIn(room.guest, there()))).toEqual(new Set([ORIGINAL, PAINTED, MASK, RESULT]))

  paint(bytesOf(17), bytesOf(19))
  await room.settle()
  expect(recipeState(there(), room.guest.images)).toBe('fits')
  expect(new Set(bytesIn(room.guest, there()))).toEqual(
    new Set([ORIGINAL, PAINTED, bytesOf(17), bytesOf(19)])
  )
  room.close()
})

test('a forgotten original is on no board shared afterwards, not a byte of it', async () => {
  const { graph, layer } = maskedDocument()
  expect(layersWithEarlierPictures(graph)).toEqual([layer()])
  graph.updateNode(layer().id, expectDefined(withoutOriginal(layer()), 'changes'))
  const beside = await share(graph)
  expect(beside.pictures()).toHaveLength(3)
  expect(beside.pictures()).not.toContainEqual(ORIGINAL)
  expect(beside.records()).not.toContain(computeImageHash(ORIGINAL))
  expect(
    recipeState(expectDefined(beside.guest.getNode(layer().id), 'layer'), beside.guest.images)
  ).toBe('fits')
  beside.close()

  graph.updateNode(layer().id, expectDefined(withoutOriginal(layer(), true), 'changes'))
  expect(earlierPictures(layer())).toEqual([])
  const flat = await share(graph)
  expect(flat.pictures()).toEqual([RESULT])
  for (const bytes of [ORIGINAL, PAINTED, MASK])
    expect(flat.records()).not.toContain(computeImageHash(bytes))
  flat.close()
})
