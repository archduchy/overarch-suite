import { describe, expect, test } from 'bun:test'

import { openCollabRoom, type RoomEditor } from '#collab/room/session'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { computeImageHash, type LazyImages } from '@open-pencil/scene-graph/images'
import { createMemoryRooms } from '@open-pencil/test-support/collab/memory-transport'

import { createRoomViewer } from '../helpers/viewer'

const name = (digit: string) => `px-${digit.repeat(32)}`
const FIRST = name('1')
const SECOND = name('2')
const LOST = name('3')
const FILES = new Map([
  [FIRST, new Uint8Array([1, 1, 1])],
  [SECOND, new Uint8Array([2, 2, 2])]
])
const hashOf = (painted: string) => computeImageHash(FILES.get(painted) ?? new Uint8Array())

/** Painted pictures as a document keeps them, whose files are there once they were asked for. */
class PaintedImages extends Map<string, Uint8Array> implements LazyImages {
  readonly stored = new Map<string, Uint8Array>()
  readonly read = new Set<string>()
  prepared = 0

  isLazy = (image: string) => image === LOST || FILES.has(image)
  share = () => new Map(this)

  async prepare() {
    this.prepared++
    await Bun.sleep(1)
    for (const image of FILES.keys()) this.read.add(image)
  }

  override get(image: string) {
    return this.read.has(image) ? FILES.get(image) : super.get(image)
  }
}

const shows = (imageHash: string): Partial<SceneNode> => ({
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
const shown = (graph: SceneGraph, id: string) => graph.getNode(id)?.fills[0]?.imageHash

/** A document that shows a painted picture, shared with someone else. */
async function share(before?: (graph: SceneGraph, page: string) => void) {
  const graph = new SceneGraph()
  const images = new PaintedImages()
  graph.images = images
  const page = graph.getPages()[0].id
  const layer = graph.createNode('RECTANGLE', page, { name: 'Photo', ...shows(FIRST) })
  before?.(graph, page)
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
  const close = () => {
    visit.dispose()
    host.dispose()
  }
  const everything = () => JSON.stringify(host.ydoc.getMap('nodes').toJSON())
  return { graph, images, layer, guest: guest.graph, settle, close, everything }
}

describe('painted pictures in a room', () => {
  test('come under the name of their bytes once those are at hand', async () => {
    const room = await share()
    expect(shown(room.guest, room.layer.id)).toBe(hashOf(FIRST))
    expect(room.guest.images.get(hashOf(FIRST))).toEqual(FILES.get(FIRST))
    expect(shown(room.graph, room.layer.id)).toBe(FIRST)

    // As an undo does to pixels that memory let go of.
    room.images.read.clear()
    room.graph.updateNode(room.layer.id, shows(SECOND))
    await room.settle()
    expect(shown(room.guest, room.layer.id)).toBe(hashOf(SECOND))
    expect(room.guest.images.get(hashOf(SECOND))).toEqual(FILES.get(SECOND))
    expect(room.everything()).not.toContain('px-')
    room.close()
  })

  test('leave the room as it is when their pixels are nowhere, and hold up nothing else', async () => {
    const room = await share()
    const asked = room.images.prepared
    room.graph.updateNode(room.layer.id, { ...shows(LOST), name: 'Moved', x: 40 })
    await room.settle()
    expect(shown(room.guest, room.layer.id)).toBe(hashOf(FIRST))
    expect(room.guest.getNode(room.layer.id)).toMatchObject({ name: 'Moved', x: 40 })
    expect(room.images.prepared).toBe(asked + 1)
    room.close()
  })

  test('are named so in what instances override too', async () => {
    let instance = ''
    const room = await share((graph, page) => {
      const component = graph.createNode('COMPONENT', page, { name: 'Card' })
      graph.createNode('RECTANGLE', component.id, { name: 'Cover', ...shows(FIRST) })
      const made = graph.createInstance(component.id, page)
      instance = made?.id ?? ''
      const cover = graph.getChildren(instance)[0]
      graph.updateNode(cover.id, shows(SECOND))
    })
    const [cover] = room.guest.getChildren(instance)
    expect(cover.fills[0].imageHash).toBe(hashOf(SECOND))
    expect(room.guest.images.get(hashOf(SECOND))).toEqual(FILES.get(SECOND))
    expect(room.everything()).not.toContain('px-')
    expect(room.everything()).toContain(hashOf(SECOND))
    room.close()
  })
})
