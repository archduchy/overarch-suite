import { decodePNG, encodePNG, TileGrid } from '@open-pencil/pixels'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { answerEndHosting } from '@/app/collab/hosting/end-prompt'
import { hostBoard, stopHosting } from '@/app/collab/hosting/host'
import { openRoomSession, type RoomSession } from '@/app/collab/session'
import { createEditorStore, type EditorStore } from '@/app/editor/session'
import { createTab } from '@/app/tabs'

import { createHostedBoards } from './hosted-boards'
import { until } from './until'

export const SIDE = 64

/** One red line across the open picture, `size` pixels thick. */
export function paintLine(store: EditorStore, y: number, size = 10): void {
  const line = expectDefined(store.pictures.session, 'open picture').beginStroke({
    size,
    hardness: 1,
    flow: 1,
    spacing: 0.1,
    opacity: 1,
    color: [255, 0, 0]
  })
  line.add([
    { x: 5, y, pressure: 1 },
    { x: 55, y, pressure: 1 }
  ])
  line.end()
}

export const shownName = (graph: SceneGraph, id: string) =>
  graph.getNode(id)?.fills[0]?.imageHash ?? ''

async function pixelsOf(bytes: Uint8Array | undefined): Promise<Uint8Array> {
  const grid = await decodePNG(expectDefined(bytes, 'picture'))
  return new Uint8Array(grid.toRgba())
}

export const shownPixels = (graph: SceneGraph, id: string) =>
  pixelsOf(graph.images.get(shownName(graph, id)))

/** Waits until the guest shows another picture than `before`, and gives its name. */
export async function nextShown(graph: SceneGraph, id: string, before: string): Promise<string> {
  await until(() => shownName(graph, id) !== before && graph.images.has(shownName(graph, id)))
  return shownName(graph, id)
}

/** Boards whose document has a painted picture, each with one guest. */
export function createPaintedBoards() {
  const { services, letIn, close } = createHostedBoards()
  const rooms: RoomSession[] = []
  const visitors: EditorStore[] = []

  function leave() {
    for (const room of rooms.splice(0)) room.dispose()
  }

  return {
    /** A document with a picture that was painted on twice, on a board with one guest. */
    async paintedBoard() {
      const { store } = createTab()
      const imageHash = store.storeImage(new Uint8Array(encodePNG(new TileGrid(SIDE, SIDE))))
      const { id } = store.graph.createNode('RECTANGLE', store.state.currentPageId, {
        name: 'Photo',
        width: SIDE,
        height: SIDE,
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
      const session = await store.pictures.open(id)
      paintLine(store, 15)
      paintLine(store, 45)
      await session.close()

      const board = expectDefined(await hostBoard(store, services), 'board')
      board.host.setDefaultRole('edit')
      board.host.setDoor(false)
      const { guest } = await letIn(board, 'Ana')
      const visitor = createEditorStore()
      visitors.push(visitor)
      rooms.push(
        openRoomSession({
          roomId: guest.roomId,
          store: visitor,
          origin: 'joined',
          joinRoom: guest.joinRoom,
          holdsDocument: true
        })
      )
      await until(() => visitor.graph.getNode(id) !== undefined)
      return { store, visitor, id, imageHash }
    },
    /** The guest goes and the host ends the board; both keep their document. */
    async end(store: EditorStore) {
      leave()
      const ending = stopHosting(store)
      answerEndHosting(true)
      await ending
    },
    async close() {
      leave()
      for (const store of visitors.splice(0)) store.dispose()
      await close()
    }
  }
}
